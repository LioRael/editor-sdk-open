#include <cmath>
#include <cstdio>
#include <cstdlib>
int main(int argc,char** argv){
 if(argc!=3)return 1;
 const double radius=std::atof(argv[1]),phase=std::atof(argv[2]);
 if(!(radius>=1&&radius<=45&&phase>=0&&phase<=1))return 2;
 const double x=160+90*std::cos(phase*6.283185307),y=90+40*std::sin(phase*6.283185307);
 std::printf("P6\n320 180\n255\n");
 for(int j=0;j<180;j++)for(int i=0;i<320;i++){
 const bool inside=(i-x)*(i-x)+(j-y)*(j-y)<radius*radius;
 const unsigned char pixel[3]={234,static_cast<unsigned char>(inside?69:231),static_cast<unsigned char>(inside?24:222)};
 std::fwrite(pixel,1,3,stdout);
 }
}
